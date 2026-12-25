import type { KeptEvent, NewerEvent, RunEvent, RunEventType, RunRecord } from '../contracts/index.ts'
import { ManualClock } from './manual-clock.ts'

/** The event, for a test in which every one was written by this version. */
export function known(event: RunEvent | NewerEvent): RunEvent {
  if (event.type === 'newer') throw new Error(`Nobody here knows version ${event.wrote.v} of ${event.wrote.type}`)
  return event
}

/** The record of runs in memory. It outlives a restart of the engine: go on with the same object. */
export class MemoryRecord implements RunRecord {
  readonly events: Array<KeptEvent & { eventKey: string }> = []
  private readonly byKey = new Map<string, KeptEvent>()
  private readonly numbers = new Map<string, number>()

  constructor(private readonly clock: { now(): Date } = new ManualClock()) {}

  async append({ scope, eventKey, actor, event }: Parameters<RunRecord['append']>[0]): Promise<KeptEvent> {
    const name = `${scope.areaId} ${scope.runId} ${eventKey}`
    const there = this.byKey.get(name)
    if (there) return structuredClone(there)
    const number = (this.numbers.get(scope.runId) ?? 0) + 1
    this.numbers.set(scope.runId, number)
    // Made of JSON, as the real record gives it back
    const kept: KeptEvent = JSON.parse(JSON.stringify({ ...scope, number, at: this.clock.now().toISOString(), actor, event, previousDigest: null, digest: `digest-${scope.runId}-${number}` }))
    this.events.push({ ...kept, eventKey })
    this.byKey.set(name, kept)
    return structuredClone(kept)
  }

  async read({ areaId, runId, after, limit }: Parameters<RunRecord['read']>[0]): Promise<KeptEvent[]> {
    return this.events.filter(one => one.areaId === areaId && one.runId === runId && one.number > after).slice(0, limit).map(({ eventKey: _, ...kept }) => structuredClone(kept))
  }

  /** What happened in one run, in its order; of one type, when it is named. */
  of(runId: string): RunEvent[]
  of<T extends RunEventType>(runId: string, type: T): Array<Extract<RunEvent, { type: T }>>
  of(runId: string, type?: RunEventType): RunEvent[] {
    return this.events.filter(one => one.runId === runId && (type === undefined || one.event.type === type)).map(({ event }) => known(event))
  }
}
