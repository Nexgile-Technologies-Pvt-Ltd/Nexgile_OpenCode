/** Steps that wait for an event from outside, and the way of an event to them. */
import { type Clock, type DurableEngine, type Json, type RunScope, UnknownRun } from '../contracts/index.ts'
import { eventSignal, type EventWaits } from '../interpreter/index.ts'
import { spelled } from '../ledger/key.ts'
import { deleteEventWaits, listEventWaits, putEventWait, sha256, type Store } from '../store/index.ts'

export interface EventFromOutside {
  areaId: string
  /** The id of the event, as the workflows name it. */
  event: string
  /** Which one of them, such as the number of the invoice. */
  key: string
  /** What it brings. Each step takes from it what its `output` says. */
  value: Json
  /** The id of this very event: the same one again does nothing more. */
  eventId: string
}

const MOST_KEY = 500
/** A key that is too long for an index, or that nobody may read here, is compared by its digest. */
const digestOf = (key: string): string => `sha256:${sha256(key)}`

export class StoredEventWaits implements EventWaits {
  constructor(private readonly options: { store: Store; engine: Pick<DurableEngine, 'signal'>; clock: Pick<Clock, 'now'> }) {}

  async expect({ scope: { areaId, runId }, step, event, key: given, isHidden, until }: Parameters<EventWaits['expect']>[0]): Promise<void> {
    const { store, clock } = this.options
    const key = spelled(given)
    await store.inArea(areaId, tx => putEventWait(tx, { runId, step, event, key: isHidden || key.length > MOST_KEY ? digestOf(key) : key, until, at: clock.now() }), 'events.expect')
  }

  async forget({ scope: { areaId, runId }, step }: { scope: RunScope; step: string }): Promise<void> {
    await this.options.store.inArea(areaId, tx => deleteEventWaits(tx, runId, step), 'events.forget')
  }

  /**
   * Brings an event to every step that waits for it, and gives how many heard it. An event that comes before the step waits is heard by
   * nobody: whoever has it keeps it. After a stop in the middle, call it again with the same `eventId`.
   */
  async tell({ areaId, event, key: given, value, eventId }: EventFromOutside): Promise<number> {
    const { store, engine } = this.options
    // how the sender spells the key does not matter, as for the key of a case
    const key = spelled(given)
    const waits = await store.inArea(areaId, tx => listEventWaits(tx, event, [...(key.length <= MOST_KEY ? [key] : []), digestOf(key)]), 'events.tell')
    let heard = 0
    for (const { runId, step } of waits) {
      const said = await engine.signal({ runId, name: eventSignal(step), signalId: `event:${eventId}:${step}`, value }).catch(error => {
        // Its row is there and the engine has forgotten it. The others still hear the event
        if (error instanceof UnknownRun) return 'run_over' as const
        throw error
      })
      if (said !== 'run_over') heard++
    }
    return heard
  }
}
