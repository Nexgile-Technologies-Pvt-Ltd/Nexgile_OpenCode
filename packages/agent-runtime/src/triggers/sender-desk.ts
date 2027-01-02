/** What a person decides about one sender with very many starts (`senders.ts`): what is held goes on, or all of it is canceled. */
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { endManyFromOne, type HeldSender, letSenderGoOn, listHeldOfSender, type Store } from '../store/index.ts'

export interface SenderDeskOptions {
  store: Store
  clock: Clock
  cancel(run: { areaId: string; runId: string; parentRunId: string | null; reason: string }): Promise<boolean>
  /** Something can begin now. */
  onWaits(): void
}

/** Runs that are canceled with one request, and how many of them at the same time. */
export const MOST_CANCELED = 1_000
const AT_ONCE = 10

type Of = Pick<HeldSender, 'triggerId' | 'runId'>
type Said = { by: string; reason: string }

export class SenderDesk {
  constructor(private readonly options: SenderDeskOptions) {}

  /** What came from the sender of this run stands in the line with the others, and the next hour is counted anew. Gives how many: 0 when nothing waits for a person. */
  async goOn(areaId: string, of: Of, { by, reason }: Said): Promise<number> {
    const { store, clock, onWaits } = this.options
    const runs = await store.inArea(areaId, async (tx) => {
      const runs = await letSenderGoOn(tx, of)
      if (runs > 0) await addAreaEvent(tx, clock, { type: 'start.sender_goes_on', v: 1, actor: { kind: 'person', id: by }, details: { trigger: of.triggerId, run: of.runId, runs, why: reason } })
      return runs
    }, 'starts.sender-goes-on')
    if (runs > 0) onWaits()
    return runs
  }

  /**
   * All of them are canceled, and never did anything. The sender is not let go on: what else comes is held as before, for as long as it comes this fast. `left`: one request
   * cancels `MOST_CANCELED` at most.
   */
  async cancel(areaId: string, of: Of, { by, reason }: Said): Promise<{ ended: number; left: number }> {
    const { store, clock, cancel } = this.options
    const found = await store.inArea(areaId, (tx) => listHeldOfSender(tx, of, MOST_CANCELED + 1), 'starts.of-sender')
    const runs = found.slice(0, MOST_CANCELED)
    let ended = 0
    for (let at = 0; at < runs.length; at += AT_ONCE) {
      const done = await Promise.all(runs.slice(at, at + AT_ONCE).map((runId) => cancel({ areaId, runId, parentRunId: null, reason: `One of ${found.length > MOST_CANCELED ? `more than ${MOST_CANCELED}` : runs.length} of the same sender: ${reason}` })))
      ended += done.filter(Boolean).length
    }
    await store.inArea(areaId, async (tx) => {
      await endManyFromOne(tx)
      if (ended > 0) await addAreaEvent(tx, clock, { type: 'start.sender_canceled', v: 1, actor: { kind: 'person', id: by }, details: { trigger: of.triggerId, run: of.runId, runs: ended, why: reason } })
    }, 'starts.sender-canceled')
    return { ended, left: found.length - runs.length }
  }
}
