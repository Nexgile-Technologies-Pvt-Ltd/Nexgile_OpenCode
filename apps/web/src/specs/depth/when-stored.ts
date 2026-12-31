/**
 * What somebody types is stored a few seconds after the last key, and until then the server does not know a requirement that is already on the
 * screen. Whoever answers one of its cases at once has done nothing wrong: the answer waits for the text.
 */
import { reasonOf } from '../../shell/errors'

/** The waits between the tries, twelve seconds together. */
export const TRIES_AFTER_MS = [500, 1_000, 1_500, 2_000, 3_000, 4_000] as const

/** The server does not have this requirement (yet). */
export const isNotStored = (error: unknown): boolean => reasonOf(error) === 'requirement_gone'

/** `send`, again while the requirement is not stored; any other answer, and the last one, goes to the caller. */
export async function whenStored<T>(send: () => Promise<T>, wait: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms))): Promise<T> {
  for (const ms of TRIES_AFTER_MS) {
    try {
      return await send()
    } catch (error) {
      if (!isNotStored(error)) throw error
    }
    await wait(ms)
  }
  return send()
}
