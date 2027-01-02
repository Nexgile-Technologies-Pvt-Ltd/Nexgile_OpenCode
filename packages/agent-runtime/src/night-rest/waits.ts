/** Runs that wait for the morning hear of it when an administrator has changed the rule: what may go out now does not wait until eight. */
import { type DurableEngine, morningSignal, UnknownRun } from '../contracts/index.ts'
import { listWaitsForMorning, type Store } from '../store/index.ts'

export class MorningWaits {
  constructor(private readonly parts: { store: Store; engine: Pick<DurableEngine, 'signal'> }) {}

  /** Each of them asks the gateway once more, and waits again where the new rule says the same. Returns how many there were. */
  async askAgain(areaId: string): Promise<number> {
    const { store, engine } = this.parts
    const waits = await store.inArea(areaId, (tx) => listWaitsForMorning(tx), 'night_rest.waits')
    for (const { runId, requestKey } of waits) {
      const name = morningSignal(requestKey)
      try {
        await engine.signal({ runId, name, signalId: `${name}:${Bun.randomUUIDv7()}`, value: null })
      } catch (error) {
        // it has ended in between
        if (!(error instanceof UnknownRun)) throw error
      }
    }
    return waits.length
  }
}
