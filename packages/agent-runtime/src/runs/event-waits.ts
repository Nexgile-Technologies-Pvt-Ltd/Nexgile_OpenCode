/** Steps that wait for an event from outside, and the way of an event to them. */
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { type Clock, type ContentChecks, type DurableEngine, type Json, type RunScope, UnknownRun } from '../contracts/index.ts'
import { eventSignal, type EventWaits, lookAtEvent } from '../interpreter/index.ts'
import { spelled } from '../ledger/key.ts'
import { addAreaEvent, type RuntimeKeys } from '../record/index.ts'
import { type AreaActor, deleteEventWaits, isSaveable, listEventWaits, putEventWait, sha256, type Store } from '../store/index.ts'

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
  /** Who brings it: it can let money go on its way, so the record names them. */
  by: AreaActor
}
/** So many runs of one event are named in the record. More hear it all the same, and are counted. */
const MOST_NAMED = 100

const MOST_KEY = 500
/** A key that is too long for an index, or that the database cannot hold, is compared by its digest. */
const digestOf = (key: string): string => `sha256:${sha256(key)}`
const canStand = (key: string): boolean => key.length <= MOST_KEY && isSaveable(key)

export class StoredEventWaits implements EventWaits {
  private readonly sealer: Sealer

  constructor(private readonly options: { store: Store; engine: Pick<DurableEngine, 'signal'>; clock: Pick<Clock, 'now'>; content: Pick<ContentChecks, 'check'>; keys: RuntimeKeys }) {
    this.sealer = createSealer(options.keys)
  }

  /**
   * What stands in place of a key that the area hides, that of the current key of the Runtime first. There are not many card numbers: with a
   * plain digest, whoever has a copy of the database could try them all.
   */
  private hidden(areaId: string, event: string, key: string): string[] {
    return this.sealer.digests(key, ['event', areaId, event]).map(digest => `hidden:${digest}`)
  }

  async expect({ scope: { areaId, runId }, step, event, key: given, isHidden, takes, until }: Parameters<EventWaits['expect']>[0]): Promise<void> {
    const { store, clock } = this.options
    const key = spelled(given)
    await store.inArea(areaId, tx => putEventWait(tx, { runId, step, event, key: isHidden ? this.hidden(areaId, event, key)[0]! : canStand(key) ? key : digestOf(key), until, takes, at: clock.now() }), 'events.expect')
  }

  async forget({ scope: { areaId, runId }, step }: { scope: RunScope; step: string }): Promise<void> {
    await this.options.store.inArea(areaId, tx => deleteEventWaits(tx, runId, step), 'events.forget')
  }

  /**
   * Brings an event to every step that waits for it, and gives how many heard it. An event that comes before the step waits is heard by
   * nobody: whoever has it keeps it. After a stop in the middle, call it again with the same `eventId`.
   */
  async tell({ areaId, event, key: given, value, eventId, by }: EventFromOutside): Promise<number> {
    const { store, engine, content, clock } = this.options
    // how the sender spells the key does not matter, as for the key of a case
    const key = spelled(given)
    const waits = await store.inArea(areaId, async tx => {
      const all = await listEventWaits(tx, event, [...(canStand(key) ? [key] : []), digestOf(key), ...this.hidden(areaId, event, key)])
      // before the first run hears it: a run that went on without a line about who let it cannot be. The key can be the number of a customer, and is left out
      if (all.length > 0) await addAreaEvent(tx, clock, { type: 'event.told', v: 1, actor: by, details: { event, count: all.length, runs: all.slice(0, MOST_NAMED).map(({ runId, step }) => ({ run: runId, step })) } })
      return all
    }, 'events.tell')
    // the number holds a digest of the key, and stays in the tables of the engine
    const [signal] = this.sealer.digests(eventId, ['signal', areaId])
    let heard = 0
    for (const { runId, caseId, step, takes } of waits) {
      // The signal stays in the tables of the engine as long as the run
      const kept = takes === null ? value : await lookAtEvent(content, { areaId, caseId, runId }, takes, value)
      const said = await engine.signal({ runId, name: eventSignal(step), signalId: `event:${signal}:${step}`, value: kept }).catch(error => {
        // Its row is there and the engine has forgotten it. The others still hear the event
        if (error instanceof UnknownRun) return 'run_over' as const
        throw error
      })
      if (said !== 'run_over') heard++
    }
    return heard
  }
}
