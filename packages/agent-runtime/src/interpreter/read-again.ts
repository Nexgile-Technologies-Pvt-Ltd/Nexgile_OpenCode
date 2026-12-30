import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { isDown } from '../store/index.ts'

/** Between two attempts, about a minute together: what keeps a thing can be away for a moment, and that ends no run. */
const READ_AGAIN_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]
/** For a database that is away there is no such end, as in a step of the engine: nobody has to change anything, and the run goes on when it is back. */
const DOWN_MS = 30_000

/** Reads something that never changes, outside of the steps of the engine: when it was read changes nothing, and it is too large to be kept for each run. `isFinal`: another attempt gives the same error. */
export async function readAgain<T>(clock: Clock, read: () => Promise<T>, isFinal: (error: unknown) => boolean = () => false): Promise<T> {
  for (let failures = 0; ; failures++) {
    try {
      return await read()
    } catch (error) {
      const wait = READ_AGAIN_MS[failures] ?? (isDown(error) ? DOWN_MS : undefined)
      if (wait === undefined || isFinal(error)) throw error
      await pause(clock, wait)
    }
  }
}
