/** The calls of models that are on their way, in the database (SEE-7, #2217). `docs/agents/stops.md#a-call-of-a-model` */
import type { CallAtWork, CallsAtWork, NamedEvent } from '../agent-step/index.ts'
import type { Clock, JsonObject, RunScope } from '../contracts/index.ts'
import { beginCallAtWork, sayCallAtWork, type Store } from '../store/index.ts'

export class StoredCallsAtWork implements CallsAtWork {
  constructor(private readonly options: { store: Store; clock: Pick<Clock, 'now'> }) {}

  begins({ areaId, runId }: RunScope, { most, ...call }: CallAtWork): Promise<boolean> {
    const { store, clock } = this.options
    return store.inArea(areaId, (tx) => beginCallAtWork(tx, { runId, ...call, most: most as unknown as JsonObject, at: clock.now() }), 'calls.begin')
  }

  tells({ areaId, runId }: RunScope, key: string, said: readonly NamedEvent[]): Promise<boolean> {
    const events = said.map(({ key: name, event }) => ({ key: name, event: event as unknown as JsonObject }))
    return this.options.store.inArea(areaId, async (tx) => (await sayCallAtWork(tx, runId, key, events)) && events.length > 0, 'calls.tell')
  }
}
